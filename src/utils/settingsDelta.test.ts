import assert from "node:assert/strict";
import test from "node:test";
import { adoptWrittenVersions, advanceSettingsBaseline, changedSettings, rolesToSend, settingsEligible, takeSettingsBaseline } from "./settingsDelta.ts";

const server = { leadStates: ["new", "won", "lost"], divisions: ["North"], taskSettings: { a: 1 }, clearSecrets: [] as string[] };
const ctx = { userId: "u1", renderEpoch: 3, currentEpoch: 3 };

test("a tab that has not completed a pull for this user sends no setting", () => {
  assert.equal(changedSettings(server, null, ctx), undefined);
  const other = takeSettingsBaseline(server, "someone-else", 3);
  assert.equal(changedSettings({ ...server, leadStates: ["x"] }, other, ctx), undefined, "another user's pull does not count");
});

test("a render older than the last pull sends no setting (its values are from before the pull)", () => {
  const baseline = takeSettingsBaseline(server, "u1", 4);
  const defaults = { ...server, leadStates: ["new"], divisions: [] };
  assert.equal(changedSettings(defaults, baseline, { userId: "u1", renderEpoch: 3, currentEpoch: 4 }), undefined);
  assert.equal(settingsEligible(baseline, { userId: "u1", renderEpoch: 4, currentEpoch: 4 }), true);
  assert.equal(settingsEligible(takeSettingsBaseline(server, "u1", 3), { userId: "u1", renderEpoch: 4, currentEpoch: 4 }), false, "a baseline from an older pull");
});

test("an unchanged block sends nothing: a record save no longer carries the settings", () => {
  const baseline = takeSettingsBaseline(server, "u1", 3);
  assert.equal(changedSettings({ ...server }, baseline, ctx), undefined);
});

test("only the keys the user changed go out", () => {
  const baseline = takeSettingsBaseline(server, "u1", 3);
  const out = changedSettings({ ...server, leadStates: ["new", "won", "lost", "later"] }, baseline, ctx);
  assert.deepEqual(Object.keys(out ?? {}), ["leadStates"]);
});

test("a deliberate empty list is a change like any other (the server asks for proof)", () => {
  const baseline = takeSettingsBaseline(server, "u1", 3);
  assert.deepEqual(changedSettings({ ...server, divisions: [] }, baseline, ctx), { divisions: [] });
});

test("secrets the user cleared always go out, a missing key and null compare equal", () => {
  const baseline = takeSettingsBaseline({ ...server, unsent: undefined }, "u1", 3);
  const out = changedSettings({ ...server, unsent: null, clearSecrets: ["apiKey"] }, baseline, ctx);
  assert.deepEqual(out, { clearSecrets: ["apiKey"] });
});

test("after a save the sent keys are the baseline, so they are not sent again", () => {
  const baseline = takeSettingsBaseline(server, "u1", 3);
  const edited = { ...server, divisions: ["North", "South"] };
  const sent = changedSettings(edited, baseline, ctx) as Record<string, unknown>;
  const next = advanceSettingsBaseline(baseline, sent);
  assert.equal(changedSettings(edited, next, ctx), undefined);
});

test("the versions a tab echoes follow its own writes: two edits of the same key in a row, emptying included", () => {
  // The server's side of the contract, reduced to what matters here: a reset-like write of a key is accepted only
  // when the echoed version is the stored one; every answer names the versions of the keys that save wrote.
  const stored: Record<string, string> = { FINANCIAL_SIMPLIFIED_TABLE: "v1", FINANCIAL_MODE: "m1", FINANCIAL_TREND: "t1", EMPLOYEE_SETTINGS: "e1", ROLES_RBAC: "r1" };
  let counter = 1;
  const save = (base: Record<string, string> | null, keys: string[], reset: boolean) => {
    const refused: string[] = [];
    const written: Record<string, string> = {};
    for (const key of keys) {
      if (reset && base?.[key] !== stored[key]) { refused.push(key); continue; }
      stored[key] = `${key}-v${++counter}`;
      written[key] = stored[key];
    }
    return { refused, written };
  };
  let base: Record<string, string> | null = { ...stored };
  for (const key of Object.keys(stored)) {
    // first edit (a deliberate empty one), then a second one right behind it, then a refill
    for (const reset of [true, true, false]) {
      const out = save(base, [key], reset);
      assert.deepEqual(out.refused, [], `${key} refused (reset=${reset})`);
      base = adoptWrittenVersions(base, out.written);
    }
  }
  // Without adopting, the second reset-like edit is the stale tab's and is refused.
  const frozen = { ...stored };
  const first = save(frozen, ["FINANCIAL_MODE"], true);
  assert.deepEqual(first.refused, []);
  assert.deepEqual(save(frozen, ["FINANCIAL_MODE"], true).refused, ["FINANCIAL_MODE"]);
});

test("adopting written versions never claims a key the save did not write", () => {
  const base = { LEAD_STATES: "a", DIVISIONS: "b" };
  assert.deepEqual(adoptWrittenVersions(base, { DIVISIONS: "b2" }), { LEAD_STATES: "a", DIVISIONS: "b2" });
  assert.deepEqual(adoptWrittenVersions(null, { X: "1" }), { X: "1" });
  assert.equal(adoptWrittenVersions(base, undefined), base);
  assert.equal(adoptWrittenVersions(base, []), base);
  assert.deepEqual(adoptWrittenVersions(base, { LEAD_STATES: 5 }), base);
});

test("roles travel only when they differ from what the server last gave this tab, and never before a pull", () => {
  const roles = [{ name: "Admin", permissions: {} }];
  assert.equal(rolesToSend(roles, null), undefined, "no pull yet");
  assert.equal(rolesToSend(roles, JSON.stringify(roles)), undefined, "unchanged: a save of anything else carries no roles");
  const edited = [{ name: "Admin", permissions: { leads: "edit" } }];
  assert.equal(rolesToSend(edited, JSON.stringify(roles)), edited, "an edit is sent");
});
