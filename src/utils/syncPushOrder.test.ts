import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { adoptWrittenVersions, rolesToSend } from "./settingsDelta.ts";
import { runInSyncOrder } from "./syncOrder.ts";

/**
 * Two saves of the same guarded key built back to back, before the first is answered (an administrator ticks two role
 * permissions in a row, a finance table is emptied row by row): the second must carry the version the first one
 * produced. The client reads `settingsVersionsRef` when the save RUNS in the lane (inside `doPush`), after the
 * answer of the one before it was adopted. These tests pin both halves: the real client functions in the order
 * App.tsx calls them, and the order of the statements in App.tsx itself.
 */
test("the second of two saves queued before the first answer carries the version the first one produced", async () => {
  let versions: Record<string, string> | null = { ROLES_RBAC: "v0" };
  let rolesBaseline: string | null = JSON.stringify([]);
  const sent: { base: Record<string, string> | null; roles: unknown }[] = [];
  const answerOf = (n: number) => ({ settingsWritten: { ROLES_RBAC: `v${n}` } });
  // What pushStateToServer does: the task runs in the lane, reads the versions at its start, then adopts the answer.
  const save = (roles: unknown[], n: number) => runInSyncOrder(async () => {
    const base = versions;
    sent.push({ base, roles: rolesToSend(roles, rolesBaseline) });
    await new Promise((r) => setTimeout(r, 15)); // the request
    versions = adoptWrittenVersions(versions, answerOf(n).settingsWritten);
    rolesBaseline = JSON.stringify(roles);
  });
  const first = save([{ name: "A" }], 1);
  const second = save([{ name: "A" }, { name: "B" }], 2); // queued before the first is answered
  await Promise.all([first, second]);
  assert.deepEqual(sent.map((s) => s.base?.ROLES_RBAC), ["v0", "v1"], "the second save proves the version the first one wrote");
  assert.deepEqual(sent[1].roles, [{ name: "A" }, { name: "B" }]);
});

test("pushStateToServer reads the settings versions inside the queued task, in the same step as it builds the body", () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "App.tsx"), "utf8");
  const task = src.indexOf("const doPush = async () =>");
  const base = src.indexOf("payload.settingsBase = settingsVersionsRef.current", task);
  const body = src.indexOf("const body = JSON.stringify(payload)", task);
  const lane = src.indexOf("return runInSyncOrder(doPush)", task);
  assert.ok(task > 0 && base > task, "settingsBase is assigned inside doPush");
  assert.ok(body > base && lane > body, "the lane runs doPush after the body is built there");
  const between = src.slice(base, body);
  assert.equal(/\bawait\b/.test(between), false, "nothing is awaited between reading the versions and building the body");
  const before = src.slice(Math.max(0, src.lastIndexOf("pushStateToServer = (", task)), task);
  assert.equal(before.includes("settingsVersionsRef.current"), false, "the versions are not captured when the save is queued");
});

test("pushStateToServer reads the record versions inside the queued task and adopts the answer inside it", () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "App.tsx"), "utf8");
  const task = src.indexOf("const doPush = async () =>");
  const base = src.indexOf("payload.recordBase = recordBaseFor(payload, recordVersionsRef.current)", task);
  const body = src.indexOf("const body = JSON.stringify(payload)", task);
  const adopt = src.indexOf("recordVersionsRef.current = settleRecordVersions(recordVersionsRef.current, payload.recordBase, out)", task);
  const lane = src.indexOf("return runInSyncOrder(doPush)", task);
  assert.ok(task > 0 && base > task, "recordBase is assigned inside doPush");
  assert.ok(body > base, "the body is built after the versions are read");
  assert.equal(/\bawait\b/.test(src.slice(base, body)), false, "nothing is awaited between reading the versions and building the body");
  assert.ok(adopt > body && lane > adopt, "the answer is adopted inside the same task, before the lane releases the next one");
  const before = src.slice(Math.max(0, src.lastIndexOf("pushStateToServer = (", task)), task);
  assert.equal(before.includes("recordVersionsRef.current"), false, "the versions are not captured when the save is queued");
});

test("a save whose answer was lost drops its bases: the failure branches of pushStateToServer settle with no answer", () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "App.tsx"), "utf8");
  const task = src.indexOf("const doPush = async () =>");
  const lane = src.indexOf("return runInSyncOrder(doPush)", task);
  const body = src.slice(task, lane);
  const lost = body.match(/recordVersionsRef\.current = settleRecordVersions\(recordVersionsRef\.current, payload\.recordBase, null\)/g) ?? [];
  assert.equal(lost.length, 2, "the error-status branch and the network-error catch both drop the bases that save carried");
  assert.ok(body.indexOf('console.warn("Failed immediate push to sync.php", err); recordVersionsRef.current = settleRecordVersions') > 0, "a timeout or dropped connection lands in the catch");
  assert.ok(body.indexOf('console.error("sync.php push failed", res.status, serverMsg); recordVersionsRef.current = settleRecordVersions') > 0, "a 4xx/5xx answer");
});

test("the fetch tap is installed before the app renders", () => {
  const main = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "main.tsx"), "utf8");
  assert.ok(main.indexOf("installRecordVersionTap()") > 0 && main.indexOf("installRecordVersionTap()") < main.indexOf("createRoot("));
});

test("a full pull remembers when it started and the adoption leaves out the bases dropped since", () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "App.tsx"), "utf8");
  const begin = src.indexOf("const pullStart = beginPull(), versionsSince = versionDropMark();");
  const apply = src.indexOf("applyServerData(data, adoptSession, pullStart, versionsSince);", begin);
  const stage = src.indexOf("versions: adoptPulledVersions(rawData.recordVersions), since: versionsSince");
  const adopt = src.indexOf("withoutDroppedSince(staged.versions, staged.since)");
  assert.ok(begin > 0 && apply > begin, "the mark is taken when the pull starts and travels with its answer");
  assert.ok(stage > 0 && adopt > 0, "the staged versions carry the mark and are filtered when they are adopted (also covers the render in between)");
});

test("a replayed push that the server refused shows the app's own toast", () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "App.tsx"), "utf8");
  assert.match(src, /usePendingPushReplay\(currentUser, isInitialSyncResolved, \(\) => .*NOT_SAVED_TOAST/);
});
